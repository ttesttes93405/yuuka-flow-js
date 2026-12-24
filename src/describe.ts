const MAX_LENGTH = 200

/** Shows any value in an error message. Never throws, and shortens long values. */
export function describeValue(value: unknown): string {
  let text: string
  try {
    // JSON.stringify returns undefined for undefined, functions and symbols.
    text = JSON.stringify(value) ?? String(value)
  } catch {
    // BigInt, circular or very deep values, or a toJSON that throws.
    text = typeof value === 'bigint' ? `${value}n` : `a value of type ${typeof value}`
  }
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}…` : text
}

/** Shows a thrown value in an error message. Never throws. */
export function describeError(error: unknown): string {
  try {
    return String(error)
  } catch {
    return describeValue(error)
  }
}
