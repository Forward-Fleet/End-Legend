/* ═══════════════════════════════════════════════
   EndLegend Online — Supabase 公共模块（纯静态前端）
   只使用 publishable key（公开可安全嵌入浏览器）
   ═══════════════════════════════════════════════ */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const SUPABASE_URL = 'https://fgnanypxfxbspnsvusst.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_NYo5sk0mAkgFT_z8CKerBA_LSNWio4U';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

// 当前用户（未登录返回 null）；持久化在 localStorage，由 supabase-js 管理
export async function getCurrentUser() {
  const { data, error } = await supabase.auth.getUser();
  return error ? null : (data?.user || null);
}

export async function signOut() {
  // global：吊销 refresh token（所有会话），这样游戏客户端下次校验时会发现登录态已失效
  const { error } = await supabase.auth.signOut({ scope: 'global' });
  return !error;
}

// 官网账号名称：profile 表通过 id 关联 auth.users（数据库表需在 Supabase 后台创建）
export async function getProfile(userId) {
  if (!userId) return null;
  const { data, error } = await supabase
    .from('profile')
    .select('id, display_name, created_at')
    .eq('id', userId)
    .maybeSingle();
  return error ? null : data;
}

export async function saveDisplayName(userId, displayName) {
  if (!userId) return { error: '未登录' };
  const name = String(displayName || '').slice(0, 24).trim();
  if (!name) return { error: '名称不能为空' };
  const { error } = await supabase
    .from('profile')
    .upsert({ id: userId, display_name: name, updated_at: new Date().toISOString() }, { onConflict: 'id' });
  return { error: error?.message || null };
}

/* 渲染右上角账户按钮（所有官网页面共用）
   container: 元素 id 或元素本身；行为：未登录→「登录 / 注册」跳 login.html；
   已登录→「我的」跳 profile.html */
export async function renderAccountButton(container) {
  const el = typeof container === 'string' ? document.getElementById(container) : container;
  if (!el) return;
  const user = await getCurrentUser();
  if (user) {
    el.innerHTML = '<a class="nav-account" href="profile.html">我的</a>';
  } else {
    el.innerHTML = '<a class="nav-account" href="login.html">登录 / 注册</a>';
  }
}
