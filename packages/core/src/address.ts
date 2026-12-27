export const isAddress = (value: unknown): value is `0x${string}` =>
  typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value)

// Upper and lower case spellings of an address are the same address.
export const sameAddress = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase()
