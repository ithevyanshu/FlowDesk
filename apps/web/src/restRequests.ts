// REST requests: calls to other systems' APIs (apps/api/src/rest-requests).
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const
export type HttpMethod = (typeof HTTP_METHODS)[number]
export type RestAuth = 'none' | 'basic' | 'bearer' | 'header'
export const AUTH_LABEL: Record<RestAuth, string> = { none: 'No sign-in', basic: 'User name and password', bearer: 'Bearer token', header: 'Key in a header' }
export type RestBody = 'none' | 'json' | 'form' | 'text'
export const BODY_LABEL: Record<RestBody, string> = { none: 'No body', json: 'JSON', form: 'Form fields', text: 'Plain text' }

export interface NameValue {
  name: string
  value: string
}
export interface RestMethodInput {
  name: string
  method: HttpMethod
  path: string
  query: NameValue[]
  headers: NameValue[]
  bodyType: RestBody
  body: string
}
export interface RestMethod extends RestMethodInput {
  id: string
  /** The {{words}} it needs values for. */
  words: string[]
}
export interface RestRequestInput {
  name: string
  description: string
  url: string
  auth: RestAuth
  authName: string
  headers: NameValue[]
}
export interface RestRequest extends RestRequestInput {
  id: string
  hasSecret: boolean
}
export interface RestRequestRow extends RestRequest {
  methods: number
  lastSentAt: string | null
}
export interface RestCall {
  id: number
  method: string
  methodId: string
  by: string | null
  rule: string | null
  ruleId: string | null
  record: string
  state: 'waiting' | 'sending' | 'answered' | 'failed'
  status: number | null
  ms: number | null
  error: string | null
  createdAt: string
}
export interface RestRequestDetail extends RestRequest {
  methods: RestMethod[]
  calls: RestCall[]
}
/** A method to choose in an automation rule. */
export interface RestChoice {
  id: string
  name: string
  method: HttpMethod
  request: string
  words: string[]
}
export type RestResult = { sent: { method: string; url: string } | null } & (
  | { ok: true; answer: { status: number; statusText: string; headers: NameValue[]; body: string | null; cut: boolean; ms: number } }
  | { ok: false; error: string; ms: number }
)
export const hasBody = (m: HttpMethod) => m !== 'GET' && m !== 'HEAD'
