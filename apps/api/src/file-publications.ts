// The Document host's generated render and theme preview IDs include a 40-character digest.
export const listedPublication = (idExpression: string) =>
  `${idExpression} !~ '^(document|theme)-preview-[0-9a-f]{40}$'`;
