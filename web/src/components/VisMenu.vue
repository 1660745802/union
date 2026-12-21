<script setup lang="ts">
// 「谁能看到」菜单（VISUAL-UPGRADE §4 / DESIGN-SYSTEM §5.3）：按钮显示当前值（图标 + 中文），点开向上/下弹出三档菜单：
// 每项 图标 + 名称 + 一句解释 + 选中勾；未绑定时「情侣」不出现，底部注一句；胶囊开启时只列 情侣、私密。
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { Visibility } from '../api/types.js';
import { VIS_ICON, VIS_META, VIS_ORDER } from '../composables/visibility.js';

const props = withDefaults(
  defineProps<{
    modelValue: Visibility;
    hidden?: Visibility[];
    align?: 'up' | 'down';
    note?: string;
    compact?: boolean;
    buttonLabel?: string;
    /** 不能选的档位 → 理由；以禁用行显示，理由单独一行 */
    locked?: Partial<Record<Visibility, string>>;
  }>(),
  { hidden: () => [], align: 'up', note: '', compact: false, buttonLabel: '', locked: () => ({}) },
);
const emit = defineEmits<{ 'update:modelValue': [Visibility] }>();
const open = ref(false);
const root = ref<HTMLElement | null>(null);
const ICONS = VIS_ICON;
const options = computed(() => VIS_ORDER.filter((v) => !props.hidden.includes(v) || props.locked[v]));
const cur = computed(() => VIS_META[props.modelValue]);
const btnText = computed(() => props.buttonLabel || cur.value.label);
function pick(v: Visibility): void {
  open.value = false;
  if (v !== props.modelValue) emit('update:modelValue', v);
}
function onDoc(e: PointerEvent): void {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false;
}
const btn = ref<HTMLButtonElement | null>(null);
const menu = ref<HTMLElement | null>(null);
/** 打开时把焦点移到当前选中项；Esc / 选中后焦点回到按钮 */
function focusSelected(): void {
  const el = menu.value?.querySelector<HTMLButtonElement>('.vm-opt.on') ?? menu.value?.querySelector<HTMLButtonElement>('.vm-opt');
  el?.focus();
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.stopPropagation();
    open.value = false;
    btn.value?.focus();
    return;
  }
  if (!open.value || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const opts = Array.from(menu.value?.querySelectorAll<HTMLButtonElement>('.vm-opt') ?? []);
  if (!opts.length) return;
  e.preventDefault();
  const i = opts.indexOf(document.activeElement as HTMLButtonElement);
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? opts.length - 1 : e.key === 'ArrowDown' ? (i + 1) % opts.length : (i <= 0 ? opts.length - 1 : i - 1);
  opts[next]?.focus();
}
watch(open, (v) => {
  if (v) {
    document.addEventListener('pointerdown', onDoc, true);
    document.addEventListener('keydown', onKey, true);
    void nextTick(focusSelected);
  } else {
    document.removeEventListener('pointerdown', onDoc, true);
    document.removeEventListener('keydown', onKey, true);
  }
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDoc, true);
  document.removeEventListener('keydown', onKey, true);
});
</script>

<template>
  <div ref="root" class="vm" :class="{ compact }">
    <button
      ref="btn"
      type="button"
      class="vm-btn"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-label="`谁能看到：${btnText}`"
      @click="open = !open"
    >
      <svg class="vm-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path :d="ICONS[modelValue]" />
      </svg>
      <span v-if="compact" class="vm-dot" :style="{ background: cur.color }" aria-hidden="true" />
      <span class="vm-txt">{{ btnText }}</span>
      <span v-if="!compact" class="vm-label">谁能看到</span>
      <span v-if="!compact" class="caret" aria-hidden="true">▾</span>
    </button>
    <transition name="vm-pop">
      <ul ref="menu" v-if="open" class="vm-menu" :class="align" role="listbox" :aria-label="buttonLabel || '谁能看到'">
        <li v-for="v in options" :key="v" role="none">
          <button
            type="button"
            role="option"
            :aria-selected="v === modelValue"
            :aria-disabled="locked[v] && hidden.includes(v) ? true : undefined"
            class="vm-opt"
            :class="{ on: v === modelValue, locked: !!locked[v] && hidden.includes(v) }"
            @click="locked[v] && hidden.includes(v) ? undefined : pick(v)"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" :style="{ color: VIS_META[v].color }">
              <path :d="ICONS[v]" />
            </svg>
            <span class="vm-opt-text">
              <span class="vm-name">{{ VIS_META[v].label }}</span>
              <span class="vm-hint">{{ VIS_META[v].hint }}</span>
              <span v-if="locked[v] && hidden.includes(v)" class="vm-why">{{ locked[v] }}</span>
            </span>
            <span v-if="v === modelValue" class="vm-check" aria-hidden="true">✓</span>
          </button>
        </li>
        <li v-if="note" class="vm-note">{{ note }}</li>
      </ul>
    </transition>
  </div>
</template>

<style scoped>
.vm {
  position: relative;
  display: inline-flex;
}
.vm-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-6);
  min-height: 44px;
  padding: 0 var(--sp-12);
  border-radius: var(--r-pill);
  border: 1px solid var(--color-line-ctl);
  background: var(--color-card);
  color: var(--color-ink);
  font-size: var(--fs-body-s);
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
}
.vm-btn svg {
  width: 18px;
  height: 18px;
  flex: none;
}
.vm.compact .vm-btn {
  padding: 0 var(--sp-10);
  min-width: 44px;
  justify-content: center;
  gap: var(--sp-6);
}
.vm-dot {
  display: none;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex: none;
}
/* 徽标：任何宽度都是 图标 16 + 文字 12（UI-REVIEW #4） */
.vm.compact .vm-btn svg { width: 16px; height: 16px; }
.vm.compact .vm-txt { font-size: var(--fs-caption); }
.vm.compact .vm-dot { display: none; }
.vm-label {
  color: var(--color-ink-2);
  font-size: var(--fs-13);
}
.caret {
  font-size: var(--fs-13);
  color: var(--color-ink-2);
}
.vm-txt {
  font-weight: 600;
}
.vm-menu {
  position: absolute;
  z-index: 30;
  right: 0;
  min-width: 248px;
  max-width: min(300px, 86vw);
  margin: 0;
  padding: var(--sp-6);
  list-style: none;
  background: var(--color-card);
  border: 1px solid var(--color-line);
  border-radius: 18px;
  box-shadow: var(--sh-pop);
}
.vm-menu.up {
  bottom: calc(100% + 8px);
}
.vm-menu.down {
  top: calc(100% + 8px);
}
.vm-opt {
  display: flex;
  align-items: center;
  gap: var(--sp-10);
  width: 100%;
  min-height: 56px;
  padding: var(--sp-6) var(--sp-10);
  border: 0;
  border-radius: 12px;
  background: none;
  color: var(--color-ink);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}
.vm-opt:hover,
.vm-opt:focus-visible {
  background: color-mix(in srgb, var(--color-ink) 6%, transparent);
}
/* 焦点环用外描边：菜单项贴边，outline 会被 overflow 裁掉 */
.vm-opt:focus-visible {
  outline: 2px solid var(--color-a-ink);
  outline-offset: -2px;
}
.vm-opt.on {
  background: color-mix(in srgb, var(--color-ink) 5%, transparent);
}
.vm-opt svg {
  width: 20px;
  height: 20px;
  flex: none;
}
.vm-opt-text {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  line-height: 1.35;
}
.vm-name {
  font-size: var(--fs-body-s);
  font-weight: 600;
}
.vm-hint {
  font-size: var(--fs-13);
  color: var(--color-ink-2);
}
.vm-opt.locked {
  cursor: not-allowed;
}
.vm-opt.locked .vm-name,
.vm-opt.locked .vm-hint {
  color: var(--color-ink-2);
}
.vm-why {
  margin-top: var(--sp-2);
  font-size: var(--fs-13);
  color: var(--color-ink-2);
}
.vm-check {
  color: var(--color-a-ink);
  font-weight: 700;
}
.vm-note {
  padding: var(--sp-8) var(--sp-10) var(--sp-6);
  font-size: var(--fs-13);
  color: var(--color-ink-2);
  border-top: 1px dashed var(--color-line);
  margin-top: var(--sp-4);
}
.vm-pop-enter-active {
  transition: opacity 160ms var(--e-out), transform 160ms var(--e-out);
}
.vm-pop-leave-active {
  transition: opacity 100ms ease;
}
.vm-pop-enter-from {
  opacity: 0;
  transform: translateY(6px);
}
.vm-pop-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .vm-pop-enter-from {
    transform: none;
  }
}
</style>

<style scoped>
@media (max-width: 480px) {
  .vm-label {
    display: none;
  }
}
</style>
