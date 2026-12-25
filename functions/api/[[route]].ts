import app from '../../server/app'
import type { Bindings } from '../../server/db'

interface Context {
  request: Request
  env: Bindings
  ctx: ExecutionContext
}

export const onRequest = (context: Context) =>
  app.fetch(context.request, context.env, context.ctx)
