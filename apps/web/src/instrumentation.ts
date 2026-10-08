// Next.js 启动完成前注册；Node 身份模块不进入 Edge/浏览器包。
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { initializeWebIdentity } = await import('./app/ops-version/runtime-identity')
    initializeWebIdentity()
  }
}
