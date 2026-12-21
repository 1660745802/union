<script setup lang="ts">
import { useToast } from '../composables/toast.js';

const { items } = useToast();
</script>

<template>
  <div class="toast-host" aria-live="polite">
    <transition-group name="fade">
      <div v-for="t in items" :key="t.id" class="toast" role="status" :class="`tone-${t.tone}`">{{ t.text }}</div>
    </transition-group>
  </div>
</template>

<style scoped>
.toast-host {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 100px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--sp-8);
  pointer-events: none;
  z-index: 60;
  padding: 0 var(--sp-16);
}
.toast {
  background: var(--color-ink);
  color: var(--color-paper);
  padding: var(--sp-10) var(--sp-16);
  border-radius: 999px;
  font-size: var(--fs-13);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.18);
}
.toast.tone-error {
  background: var(--color-danger);
  color: var(--color-on-primary);
}
.toast.tone-success {
  background: var(--color-ok);
  color: var(--color-on-primary);
}
</style>
