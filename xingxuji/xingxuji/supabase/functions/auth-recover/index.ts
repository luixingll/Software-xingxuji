import { createClient } from 'npm:@supabase/supabase-js@2.99.2'
import { recoveryHandler } from '../_shared/password-recovery.js'

const env = (key: string) => Deno.env.get(key)
const baseUrl = env('AUTH_SITE_URL')
const rateSecret = env('AUTH_RECOVERY_RATE_SECRET')
const url = env('SUPABASE_URL')
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY')
const publishableKey = env('AUTH_SUPABASE_PUBLISHABLE_KEY') || env('SUPABASE_ANON_KEY')

function configure() {
  if (!baseUrl || !rateSecret || rateSecret.length < 32 || !url || !serviceKey || !publishableKey) return null
  const options = {
    auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false },
    global: { fetch: (input: RequestInfo | URL, options?: RequestInit) => fetch(input,{ ...options,signal:AbortSignal.timeout(8000) }) },
  }
  const server = createClient(url,serviceKey,options)
  const auth = createClient(url,publishableKey,options).auth
  return recoveryHandler({
    baseUrl, rateSecret,
    extraOrigins: (env('AUTH_CLIENT_ORIGINS') ?? '').split(',').map(origin=>origin.trim()).filter(Boolean),
    async reserve(emailKey: string) {
      const { data,error } = await server.rpc('reserve_password_recovery',{p_email_key:emailKey})
      if (error || !Number.isInteger(data)) throw new Error('Recovery limit unavailable')
      return data
    },
    send: (email: string,redirectTo: string) => auth.resetPasswordForEmail(email,{redirectTo}),
  })
}

const handler = configure()
Deno.serve(request=>handler ? handler(request) : Response.json({message:'暂时无法发送，请稍后重试。'},
  {status:503,headers:{'Cache-Control':'no-store'}}))
