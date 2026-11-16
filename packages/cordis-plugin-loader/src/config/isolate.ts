import { Context } from '@keeco/cordis';
import type { Dict } from '@keeco/cosmokit';
import { Entry } from './entry.js';

declare module './entry.js' {
  interface EntryOptions {
    intercept?: Dict | null;
    isolate?: Dict<true | string> | null;
  }

  interface Entry {
    realm: LocalRealm;
  }
}

function swap<T extends {}>(target: T, source?: T | null) {
  for (const key of Reflect.ownKeys(target)) {
    Reflect.deleteProperty(target, key);
  }
  for (const key of Reflect.ownKeys(source || {})) {
    Reflect.defineProperty(target, key, Reflect.getOwnPropertyDescriptor(source!, key)!);
  }
}

/** Symbol realm used to isolate service implementations by entry or label. */
export abstract class Realm {
  protected store: Dict<symbol> = Object.create(null);

  abstract get suffix(): string;

  access(key: string, create = false) {
    if (create) {
      return (this.store[key] ??= Symbol(`${key}${this.suffix}`));
    } else {
      return this.store[key] ?? Symbol(`${key}${this.suffix}`);
    }
  }

  delete(key: string) {
    delete this.store[key];
  }

  get size() {
    return Object.keys(this.store).length;
  }
}

/** Entry-local isolation realm. */
export class LocalRealm extends Realm {
  constructor(private entry: Entry) {
    super();
  }

  get suffix() {
    return '#' + this.entry.options.id;
  }
}

/** Named isolation realm shared by entries that use the same label. */
export class GlobalRealm extends Realm {
  constructor(public label: string) {
    super();
  }

  get suffix() {
    return '@' + this.label;
  }
}

/**
 * Whether `table` resolves `name` through `boundary`, that is, `boundary` is
 * in the prototype chain of `table` and no table between them maps `name`.
 */
function within(table: Dict<symbol> | null, boundary: Dict<symbol>, name: string) {
  while (table) {
    if (table === boundary) return true;
    if (Object.hasOwn(table, name)) return false;
    table = Object.getPrototypeOf(table);
  }
  return false;
}

/** Install loader hooks that apply `intercept` and `isolate` entry options. */
export default function isolate(ctx: Context) {
  const loader = ctx.loader;
  const realms: Dict<GlobalRealm> = Object.create(null);

  // A provision or consumer can retain a named isolate after its entry moves.
  // Keep the name stable for the lifetime of this loader.
  function access(entry: Entry, name: string) {
    const label = entry.options.isolate?.[name];
    if (label === undefined) return;
    const realm =
      label === true
        ? (entry.realm ??= new LocalRealm(entry))
        : (realms[label] ??= new GlobalRealm(label));
    return realm.access(name, true);
  }

  ctx.on('loader/entry-init', (entry) => {
    if (!loader.owns(entry)) return;
    entry.ctx[Context.intercept] = Object.create(entry.ctx[Context.intercept]);
    entry.ctx[Context.isolate] = Object.create(entry.ctx[Context.isolate]);
  });

  ctx.on('loader/patch-context', async (entry, next) => {
    if (!loader.owns(entry)) return next();
    // step 1: generate new isolate map
    const newMap: Dict<symbol> = Object.create(entry.parent.ctx[Context.isolate]);
    for (const name of Object.keys(entry.options.isolate ?? {})) {
      newMap[name] = access(entry, name);
    }

    // step 2: generate service diff
    // `inside`: whether the provider resolves the name through the entry
    const diff: Dict<[symbol, symbol, boolean]> = Object.create(null);
    const oldMap = entry.ctx[Context.isolate];
    // `for...in` includes the names inherited from the old and new parents
    const names = new Set<string>();
    for (const name in oldMap) names.add(name);
    for (const name in newMap) names.add(name);
    for (const name of names) {
      if (newMap[name] === oldMap[name]) continue;
      for (const symbol of [oldMap[name], newMap[name]]) {
        const impl = symbol && entry.ctx.reflect.store[symbol];
        if (!impl) continue;
        // the provision context, which may isolate the name apart from its fiber
        const inside = within(impl.ctx[Context.isolate], oldMap, name);
        diff[name] = [oldMap[name], newMap[name], inside];
        if (!inside) break;
      }
    }

    // step 3: set prototype for transferred context
    Object.setPrototypeOf(entry.ctx[Context.isolate], entry.parent.ctx[Context.isolate]);
    Object.setPrototypeOf(entry.ctx[Context.intercept], entry.parent.ctx[Context.intercept]);
    swap(entry.ctx[Context.isolate], newMap);
    swap(entry.ctx[Context.intercept], entry.options.intercept);

    // step 4: reload fiber
    await next();

    // step 5: replace service impl
    for (const [symbol1, symbol2, inside] of Object.values(diff)) {
      const impl = entry.ctx.reflect.store[symbol1];
      if (inside && impl && !entry.ctx.reflect.store[symbol2]) {
        entry.ctx.reflect.store[symbol2] = impl;
        delete entry.ctx.reflect.store[symbol1];
        impl.isolate = symbol2;
      }
    }

    // step 6: reflect notify
    // The fibers on each side of the move are notified from a context that
    // resolves the names to that side, which reports the service of that side.
    // The entry's isolate map is swapped in place, so `oldMap` is still the
    // boundary; a context is affected if it lies on the other side of it.
    for (const side of [0, 1] as const) {
      let notifier = entry.ctx;
      for (const [name, symbols] of Object.entries(diff)) {
        if (symbols[side]) notifier = notifier.isolate(name, symbols[side]);
      }
      notifier.reflect.notify(Object.keys(diff), (ctx, name) => {
        const [, , inside] = diff[name];
        const symbol = diff[name][side];
        return (
          !!symbol &&
          ctx[Context.isolate][name] === symbol &&
          within(ctx[Context.isolate], oldMap, name) !== inside
        );
      });
    }
  });
}
