import type { Plugin } from '@keeco/cordis';

/** A host supplies the arguments for this installation after checking its digest and permissions. */
export function hostedPlugin<Args extends unknown[]>(
  name: string,
  factory: (...args: Args) => Plugin
): Plugin.Object {
  const facility = name + '.facilities';
  return {
    name,
    inject: [facility],
    async apply(ctx) {
      const args = ctx.get(facility) as Args;
      await ctx.plugin(factory(...args));
    }
  };
}
