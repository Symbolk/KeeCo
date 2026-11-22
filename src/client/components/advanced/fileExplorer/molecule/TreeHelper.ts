// DTStack/Molecule, src/utils/tree.ts, f8552c48181468adb523ef07307bf2c9c883e05a (MIT).
interface TreeModel<T> {
  id: string;
  children?: T[];
}
interface TreeModelNode<T extends TreeModel<T>> {
  node: T;
  parent?: T;
}

/**
 * Traverse tree-like structures in javascript.
 * Since it not manipulates data, re-new dataModel each time data structure changed
 */
export class TreeHelper<T extends TreeModel<T>> {
  private map = new Map<string, TreeModelNode<T>>();

  constructor(data: T | T[]) {
    this.generate(Array.isArray(data) ? data : [data]);
  }

  private generate(arr: T[]) {
    const stack: TreeModelNode<T>[] = arr.map((i) => ({ node: i }));
    while (stack.length) {
      const item = stack.pop()!;
      if (this.map.has(item.node.id)) continue;
      this.map.set(item.node.id, item);
      if (Array.isArray(item.node.children)) {
        for (const node of item.node.children) stack.push({ node, parent: item.node });
      }
    }
  }

  public getNode(key: string) {
    return this.map.get(key)?.node;
  }

  public getParent(key: string) {
    return this.map.get(key)?.parent;
  }
}
