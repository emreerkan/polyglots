/** What a request has sent, to be looked at name by name. Empty for a body that is no object. */
export const fieldsOf = (body: unknown): Record<string, unknown> => (typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {})
