<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { errorMessage, useToast } from '../composables/toast.js';
import logoMark from '../assets/art/logo-mark.webp';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();
const toast = useToast();

const username = ref('');
const password = ref('');
const busy = ref(false);
const err = ref('');

async function submit(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  err.value = '';
  try {
    await auth.login(username.value.trim(), password.value);
    const rawNext = typeof route.query.next === 'string' ? route.query.next : '/';
    const next = /^\/(?!\/)/.test(rawNext) ? rawNext : '/';
    await router.replace(next);
  } catch (e) {
    err.value = errorMessage(e, '没登录上，检查一下账号和密码');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="auth">
    <div class="brand">
      <img :src="logoMark" class="brand-mark" alt="并集 Union" />
      <p class="brand-word serif"><span class="brand-a">并</span><span class="brand-b">集</span></p>
      <p class="muted tagline">两个人的共同空间</p>
    </div>

    <form class="card form" @submit.prevent="submit">
      <label class="label" for="login-username">账号</label>
      <input id="login-username" v-model="username" class="field" autocomplete="username" placeholder="你的账号" required />
      <label class="label" for="login-password">密码</label>
      <input id="login-password" v-model="password" class="field" type="password" autocomplete="current-password" placeholder="••••••••" required />
      <p v-if="err" class="err" role="alert" aria-live="polite">{{ err }}</p>
      <button class="btn btn-primary wide" type="submit" :disabled="busy">{{ busy ? '登录中…' : '登录' }}</button>
    </form>

    <div class="foot">
      <router-link v-if="auth.status?.registration_mode !== 'closed'" to="/register">注册新账号</router-link>
      <router-link v-if="auth.status?.needs_setup" to="/setup">初始化站点</router-link>
    </div>
  </div>
</template>

<style scoped>
.brand-mark { width: 96px; height: 96px; object-fit: contain; animation: rise 520ms var(--e-out) both; }
.brand-word { margin: var(--sp-4) 0 0; font-size: var(--fs-28); font-weight: 700; }
.auth {
  max-width: 380px;
  margin: 0 auto;
  padding: var(--sp-60) var(--sp-18) var(--sp-30);
  display: flex;
  flex-direction: column;
  gap: var(--sp-22);
}
.brand {
  font-size: var(--fs-34);
  font-weight: 800;
  letter-spacing: 4px;
}
.brand-a {
  color: var(--color-a-ink);
}
.brand-b {
  color: var(--color-b);
}
.tagline {
  font-size: var(--fs-13);
  letter-spacing: 1px;
  margin: var(--sp-6) 0 0;
}
.form {
  padding: var(--sp-18);
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}
.form .field + .label {
  margin-top: var(--sp-12);
}
.wide {
  margin-top: var(--sp-16);
  width: 100%;
}
.err {
  color: var(--color-danger);
  font-size: var(--fs-13);
  margin: var(--sp-10) 0 0;
}
.foot {
  display: flex;
  justify-content: center;
  gap: var(--sp-18);
  font-size: var(--fs-13);
}
.foot a {
  color: var(--color-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 var(--sp-18);
  border: 1px solid var(--color-line-ctl);
  border-radius: var(--r-md);
  font-size: var(--fs-body-s);
}
@media (min-width: 1024px) {
  .auth {
    max-width: 400px;
    min-height: 100vh;
    justify-content: center;
    padding-top: var(--sp-30);
  }
}
</style>
