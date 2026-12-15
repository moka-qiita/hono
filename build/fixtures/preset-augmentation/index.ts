import { languageDetector } from 'hono/language'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import { timing } from 'hono/timing'
import { Hono } from 'hono/tiny'

const app = new Hono()

app.use(requestId())
app.use(languageDetector({}))
app.use(secureHeaders())
app.use(timing())

app.get('/', (c) => {
  const requestIdVar: string = c.get('requestId')
  const languageVar: string = c.get('language')
  const nonceVar: string | undefined = c.get('secureHeadersNonce')
  const metricVar: object | undefined = c.get('metric')
  const requestIdProp: string = c.var.requestId
  const languageProp: string = c.var.language
  const nonceProp: string | undefined = c.var.secureHeadersNonce
  const metricProp: object | undefined = c.var.metric
  return c.json({
    requestIdVar,
    languageVar,
    nonceVar,
    metricVar,
    requestIdProp,
    languageProp,
    nonceProp,
    metricProp,
  })
})

export type AppType = typeof app

// Unknown keys must stay invalid: the augmentation must not widen
// ContextVariableMap to accept arbitrary keys.
app.get('/unknown', (c) => {
  // @ts-expect-error unknown variable key
  const unknownVar = c.get('unknownKey')
  // @ts-expect-error unknown variable key
  const unknownProp = c.var.unknownKey
  return c.json({ unknownVar, unknownProp })
})
