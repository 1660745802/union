<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { errorMessage, useToast } from '../composables/toast.js';

const auth = useAuthStore();
const router = useRouter();
const toast = useToast();

const username = ref('');
const password = ref('');
const nickname = ref('');
const invite = ref('');
const busy = ref(false);
const err = ref('');

const mode = computed(() => auth.status?.registration_mode ?? 'invite');
const needInvite = computed(() => mode.value === 'invite');

async function submit(): Promise<void> {
  if (busy.value) return;
  if (!/^[a-zA-Z0-9_]{2,32}$/.test(username.value.trim())) {
    err.value = '账号需为 2–32 位字母、数字或下划线';
    return;
  }
  if (password.value.length < 8) {
    err.value = '密码至少 8 位';
    return;
  }
  // 邀请码在页面内报错（不用浏览器原生校验气泡，便于看清哪里错了）
  if (needInvite.value && !invite.value.trim()) {
    err.value = '需要朋友给你的邀请码';
    return;
  }
  busy.value = true;
  err.value = '';
  try {
    await auth.register({
      username: username.value.trim(),
      password: password.value,
      nickname: nickname.value.trim() || undefined,
      invite_code: needInvite.value ? invite.value.trim() : undefined,
    });
    toast.success('欢迎加入并集');
    await router.replace('/');
  } catch (e) {
    err.value = errorMessage(e, '没注册成功，再试一次');
    toast.error(err.value);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="auth">
    <h1 class="h">注册</h1>
    <p v-if="mode === 'closed'" class="muted">这个站点当前关闭了注册，请联系管理员。</p>

    <form v-else class="card form" @submit.prevent="submit">
      <label class="label" for="reg-username">账号</label>
      <input id="reg-username" v-model="username" class="field" autocomplete="username" placeholder="2–32 位字母数字下划线" required />
      <label class="label" for="reg-nickname">昵称（可选）</label>
      <input id="reg-nickname" v-model="nickname" class="field" placeholder="想被怎么称呼" />
      <label class="label" for="reg-password">密码</label>
      <input id="reg-password" v-model="password" class="field" type="password" autocomplete="new-password" placeholder="至少 8 位" required />
      <template v-if="needInvite">
        <label class="label" for="reg-invite">邀请码</label>
        <input id="reg-invite" v-model="invite" class="field" placeholder="朋友发给你的邀请码" autocapitalize="off" autocomplete="off" />
      </template>
      <p v-if="err" class="err" role="alert" aria-live="polite">{{ err }}</p>
      <button class="btn btn-primary wide" type="submit" :disabled="busy">{{ busy ? '注册中…' : '创建账号' }}</button>
    </form>

    <div class="foot"><router-link to="/login">已有账号，去登录</router-link></div>
  </div>
</template>

<style scoped>
.auth {
  max-width: 380px;
  margin: 0 auto;
  padding: var(--sp-48) var(--sp-18) var(--sp-30);
  display: flex;
  flex-direction: column;
  gap: var(--sp-16);
}
.h {
  font-size: var(--fs-title-1);
  margin: 0;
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
  text-align: center;
  font-size: var(--fs-13);
}
.foot a {
  color: var(--color-ink-2);
}
</style>
