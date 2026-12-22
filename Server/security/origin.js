// Origin 准入判定（纯函数，便于单测）
//
// 定位先说清楚：这是「连接准入 / 防灌水」检查，**不是身份认证**。
//   · 任何非浏览器客户端（curl / Node 脚本）只要不发 Origin 就整段绕过了；
//   · 真正的身份门禁是 ClientHello 里的 accessToken（仅在线模式开启时才校验）。
// 它真正拦住的是：路人网页里几行 JS 就能让每个访客浏览器都来连你的服，
// 让每个访客 IP 各占一个来源，从而绕过按 IP 的连接限流。
//
// 判定顺序：
//   1) 无 Origin / "null" / "file://"  → 桌面客户端（Electron loadFile）、命令行，放行
//   2) 原生 App 壳的固定来源            → 放行（见 NATIVE_SHELL_ORIGINS 注释）
//   3) 配置了 ALLOWED_ORIGINS           → 精确匹配
//   4) 未配置                           → 只放行本机来源（localhost / 127.0.0.1 / [::1]）

// 原生壳（Capacitor / Cordova）的 WebView 一定能、也只能给出这些来源：
//   · Android：页面由壳内本地服务托管，来源固定为 http://localhost（androidScheme=https 时是 https://localhost）
//   · iOS：capacitor://localhost（旧版 Cordova 为 ionic://localhost）
// 这些来源落在白名单之外时，移动端会被 403 拒绝，而桌面端因为「无 Origin」反而放行——
// 同一份服务端在两种客户端上的行为不该不一致，所以这里无条件把壳来源视为原生客户端。
export const NATIVE_SHELL_ORIGINS = Object.freeze(new Set([
  'http://localhost',
  'https://localhost',
  'capacitor://localhost',
  'ionic://localhost',
]));

// 本机来源的主机名（未配置白名单时的兜底放行范围）
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]'];

// "a, b ,c" → ['a','b','c']，容忍空格与空项
export function parseAllowedOrigins(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isNativeShellOrigin(origin) {
  return NATIVE_SHELL_ORIGINS.has(origin);
}

export function isOriginAllowed(origin, allowedOrigins = []) {
  // 1) 桌面客户端 / 命令行：根本没有 Origin
  if (!origin || origin === 'null' || origin === 'file://') return true;

  // 2) 原生 App 壳：移动端 WebView 的固定来源，与桌面端同等对待
  if (isNativeShellOrigin(origin)) return true;

  // 3) 显式白名单：域名部署时由服主自行登记
  if (allowedOrigins.length > 0) return allowedOrigins.includes(origin);

  // 4) 未配置白名单：只放行本机来源（浏览器打开 http://localhost:25565 试玩）
  try {
    return LOCAL_HOSTNAMES.includes(new URL(origin).hostname);
  } catch {
    return false;
  }
}
