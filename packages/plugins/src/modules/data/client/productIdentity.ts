export const dataProductIdentity = (product: { sourceNamespace: string; packageKey: string }) =>
  product.sourceNamespace === 'keeco-data' && product.packageKey === 'keeco-data';
