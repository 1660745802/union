<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { errorMessage, useToast } from '../composables/toast.js';

const auth = useAuthStore();
const router = useRouter();
const toast = useToast();

const username = ref('');
const password = ref('');
const nickname = ref('');
const busy = ref(false);
const err = ref('');

async function submit(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  err.value = '';
  try {
    await auth.setup({
      username: username.value.trim(),
      password: password.value,
      nickname: nickname.value.trim() || undefined,
    });
    toast.success('站点已就绪');
    await router.replace('/');
  } catch (e) {
    err.value = errorMessage(e, '没初始化成功，再试一次');
    toast.error(err.value);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="auth">
    <h1 class="h">初始化并集</h1>
    <p class="muted">创建第一个账号，它会成为站点管理员。用户、邀请码与站点功能之后在「管理」里调整（注册方式通过环境变量 ALLOW_REGISTRATION 配置）。</p>

    <form class="card form" @submit.prevent="submit">
      <label class="label">管理员账号</label>
      <input v-model="username" class="field" autocomplete="username" required />
      <label class="label">昵称</label>
      <input v-model="nickname" class="field" placeholder="可选" />
      <label class="label">密码</label>
      <input v-model="password" class="field" type="password" autocomplete="new-password" placeholder="至少 8 位" required />
      <p v-if="err" class="err">{{ err }}</p>
      <button class="btn btn-primary wide" type="submit" :disabled="busy">{{ busy ? '创建中…' : '创建管理员' }}</button>
    </form>
  </div>
</template>

<style scoped>
.auth {
  max-width: 380px;
  margin: 0 auto;
  padding: var(--sp-48) var(--sp-18) var(--sp-30);
  display: flex;
  flex-direction: column;
  gap: var(--sp-14);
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
</style>
