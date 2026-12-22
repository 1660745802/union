<script setup lang="ts">
import { useToast } from '../composables/toast.js';

const { items, dismiss } = useToast();

function runAction(id: number, fn: () => void | Promise<void>): void {
  dismiss(id);
  void fn();
}
</script>

<template>
  <div class="toast-host" aria-live="polite">
    <transition-group name="fade">
      <div v-for="t in items" :key="t.id" class="toast" role="status" :class="`tone-${t.tone}`">
        <span>{{ t.text }}</span>
        <button v-if="t.action" type="button" class="toast-act" @click="runAction(t.id, t.action.onClick)">{{ t.action.label }}</button>
      </div>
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
  display: inline-flex;
  align-items: center;
  gap: var(--sp-10);
  pointer-events: auto;
  background: var(--color-ink);
  color: var(--color-paper);
  padding: var(--sp-10) var(--sp-16);
  border-radius: var(--r-in);
  font-size: var(--fs-13);
  box-shadow: var(--sh-3, 0 6px 20px rgba(0, 0, 0, 0.18));
}
.toast-act {
  border: 0;
  background: color-mix(in srgb, currentColor 16%, transparent);
  color: inherit;
  font: inherit;
  font-weight: 700;
  padding: var(--sp-4) var(--sp-10);
  border-radius: 999px;
  cursor: pointer;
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
