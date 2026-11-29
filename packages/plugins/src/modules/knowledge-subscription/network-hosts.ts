export const hostNetworkHostLimit = 64;

export function isPublicHost(value: string) {
  return /^[a-z0-9]+(?:[.-][a-z0-9]+)*\.[a-z]{2,}$/i.test(value) && value.length <= 253;
}
