const RESERVED = new Set(
  (
    'break case catch class const continue debugger default delete do else enum export extends false finally for ' +
    'function if import in instanceof new null return super switch this throw true try typeof var void while with ' +
    'yield let static implements interface package private protected public await arguments eval undefined'
  ).split(' '),
)

/**
 * Converts a flow name to a camelCase variable name, or returns `null` if that is not a valid identifier.
 * Spaces, `_`, `.` and `-` separate words; reserved words are rejected. The CLI uses it for the generated
 * variable name, and editors can use it to warn about names the CLI would reject.
 */
export function toVariableName(name: string): string | null {
  const words = name.split(/[\s_.-]+/).filter(Boolean)
  if (words.length === 0) return null
  const [first, ...rest] = words
  const head = first!.replace(/^[A-Z]+(?=[A-Z][a-z]|\d|$)|^[A-Z]/, (m) => m.toLowerCase())
  const id = head + rest.map((w) => w[0]!.toUpperCase() + w.slice(1)).join('')
  if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(id) || RESERVED.has(id)) return null
  return id
}
