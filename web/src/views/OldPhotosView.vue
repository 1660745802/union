<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api, apiPost } from '../api/client.js';
import type { Attachment, Entry, Visibility } from '../api/types.js';
import { errorMessage, useToast } from '../composables/toast.js';
import { useCouple } from '../composables/couple.js';
import MediaImg from '../components/MediaImg.vue';
import VisibilityPicker from '../components/VisibilityPicker.vue';
import { visibilityPolicy } from '../composables/visibility.js';

const MAX_FILES = 200;
const toast = useToast();
const couple = useCouple();
const visibility = ref<Visibility>('couple');
// 旧照片导入只允许「情侣 / 私密」（没有公开）；未绑定时只剩「私密」。
const visPolicy = computed(() => visibilityPolicy({ bound: couple.bound.value, only: ['couple', 'private'], requested: visibility.value, preference: 'couple' }));
const visHidden = computed(() => visPolicy.value.hidden);

type UploadedPhoto = { uid: string; name: string; capturedAt: number; dayKey: string };

const picked = ref<File[]>([]);
const uploading = ref(false);
const progress = ref({ done: 0, total: 0 });
const uploaded = ref<UploadedPhoto[]>([]);
const failures = ref<string[]>([]);
const importing = ref(false);
const done = ref<{ imported: number; days: number } | null>(null);

const photoInput = ref<HTMLInputElement | null>(null);
const folderInput = ref<HTMLInputElement | null>(null);

function localDayKey(ts: number): string {
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dayLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y!, m! - 1, d!);
  const week = ['日', '一', '二', '三', '四', '五', '六'][dt.getDay()];
  return `${y}年${m}月${d}日 · 周${week}`;
}

function isImageFile(f: File): boolean {
  if (f.type.startsWith('image/')) return true;
  return /\.(jpe?g|png|webp|gif|heic|heif|avif)$/i.test(f.name);
}

function onPicked(list: FileList | null): void {
  if (!list) return;
  const images = Array.from(list).filter(isImageFile);
  if (!images.length) {
    toast.error('没有找到图片');
    return;
  }
  picked.value = images.slice(0, MAX_FILES);
  done.value = null;
  failures.value = [];
  if (images.length > MAX_FILES) toast.error(`一次最多选 ${MAX_FILES} 张，已取前 ${MAX_FILES} 张`);
}

const grouped = computed(() => {
  const map = new Map<string, UploadedPhoto[]>();
  for (const p of uploaded.value) {
    const list = map.get(p.dayKey) ?? [];
    list.push(p);
    map.set(p.dayKey, list);
  }
  return [...map.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([day, photos]) => ({ day, label: dayLabel(day), photos }));
});

async function uploadAll(): Promise<void> {
  if (uploading.value || importing.value || picked.value.length === 0) return;
  uploading.value = true;
  failures.value = [];
  uploaded.value = [];
  done.value = null;
  progress.value = { done: 0, total: picked.value.length };
  const batch = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    for (let i = 0; i < picked.value.length; i++) {
      const f = picked.value[i]!;
      try {
        const form = new FormData();
        form.append('file', f);
        const att = await api<Attachment>(`/attachments?client_id=old-${batch}-${i}`, { method: 'POST', form });
        // 服务端优先 EXIF 拍摄时间；没有 EXIF 时退回文件修改时间（未知则为现在）
        const lm = Math.floor(f.lastModified / 1000);
        const capturedAt = att.captured_at ?? (lm > 0 ? lm : Math.floor(Date.now() / 1000));
        uploaded.value.push({ uid: att.uid, name: f.name, capturedAt, dayKey: localDayKey(capturedAt) });
      } catch (err) {
        failures.value.push(`${f.name}：${errorMessage(err, '上传失败')}`);
      }
      progress.value = { done: i + 1, total: picked.value.length };
    }
  } finally {
    uploading.value = false;
  }
  if (!uploaded.value.length) toast.error('这批照片都没传上去，请稍后再试');
}

async function confirmImport(): Promise<void> {
  if (importing.value || uploading.value || uploaded.value.length === 0) return;
  importing.value = true;
  try {
    const res = await apiPost<{ entries: Entry[]; imported: number; days: number }>('/photos/import', {
      items: uploaded.value.map((p) => ({ attachment_uid: p.uid, captured_at: p.capturedAt })),
      visibility: visPolicy.value.effective,
      tz_offset_minutes: new Date().getTimezoneOffset(),
    });
    done.value = { imported: res.imported, days: res.days };
    uploaded.value = [];
    picked.value = [];
    toast.success(`已归档 ${res.imported} 张照片到 ${res.days} 天`);
  } catch (err) {
    toast.error(errorMessage(err, '归档没成功，再试一次'));
  } finally {
    importing.value = false;
  }
}

function reset(): void {
  picked.value = [];
  uploaded.value = [];
  failures.value = [];
  done.value = null;
  if (photoInput.value) photoInput.value.value = '';
  if (folderInput.value) folderInput.value.value = '';
}

onMounted(async () => {
  await couple.refresh();
  visibility.value = visPolicy.value.effective;
});
</script>

<template>
  <div class="page">
    <router-link to="/me" class="back">‹ 我</router-link>
    <h1 class="h">旧照片导入</h1>
    <p class="muted sub intro">把从前的照片一次选出来，按拍摄日期自动归到那一天，并集里「那年今日」也会有它。</p>

    <section v-if="!done" class="card section">
      <div class="row wrap">
        <button class="btn btn-primary" type="button" :disabled="uploading || importing" @click="photoInput?.click()">选择照片</button>
        <button class="btn" type="button" :disabled="uploading || importing" @click="folderInput?.click()">选择文件夹</button>
        <input ref="photoInput" class="sr-only" type="file" accept="image/*" multiple @change="onPicked(($event.target as HTMLInputElement).files)" />
        <input ref="folderInput" class="sr-only" type="file" webkitdirectory multiple @change="onPicked(($event.target as HTMLInputElement).files)" />
      </div>
      <p class="muted sub">支持 JPG / PNG / WebP / HEIC 等图片，一次最多 {{ MAX_FILES }} 张。有 EXIF 拍摄时间的按拍摄时间归档，没有的按文件修改时间。</p>

      <p v-if="picked.length" class="picked">已选 {{ picked.length }} 张照片</p>
      <button v-if="picked.length && !uploaded.length" class="btn btn-primary" type="button" :disabled="uploading" @click="uploadAll">
        {{ uploading ? `正在上传 ${progress.done}/${progress.total}…` : '上传并整理日期' }}
      </button>
      <progress v-if="uploading" class="bar" :value="progress.done" :max="progress.total" />

      <ul v-if="failures.length" class="failures" role="alert">
        <li v-for="(f, i) in failures" :key="i">{{ f }}</li>
      </ul>
    </section>

    <section v-if="uploaded.length && !done" class="card section">
      <h2 class="t">将归档为 {{ grouped.length }} 天</h2>
      <div v-for="g in grouped" :key="g.day" class="day">
        <div class="day-head">
          <span class="day-label">{{ g.label }}</span>
          <span class="muted sub">{{ g.photos.length }} 张</span>
        </div>
        <div class="thumbs">
          <span v-for="p in g.photos" :key="p.uid" class="thumb" :title="p.name">
            <MediaImg :uid="p.uid" :alt="p.name" />
          </span>
        </div>
      </div>

      <span class="label">谁能看到</span>
      <VisibilityPicker v-model="visibility" compact :hidden="visHidden" />
      <div class="row">
        <button class="btn btn-primary" type="button" :disabled="importing" @click="confirmImport">
          {{ importing ? '正在归档…' : `归档 ${uploaded.length} 张到时间线` }}
        </button>
      </div>
    </section>

    <section v-if="done" class="card section">
      <h2 class="t">归档完成</h2>
      <p class="muted sub">{{ done.imported }} 张照片已经回到 {{ done.days }} 天的位置上了。</p>
      <div class="row">
        <router-link class="btn btn-primary" to="/">去看看时间线</router-link>
        <button class="btn" type="button" @click="reset">再导入一批</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.page {
  max-width: 680px;
  margin: 0 auto;
  padding: var(--sp-16) var(--sp-16) var(--sp-48);
}
.back {
  display: inline-block;
  min-height: 44px;
  line-height: 44px;
  color: var(--color-ink-2);
  text-decoration: none;
}
.h {
  margin: var(--sp-4) 0 var(--sp-6);
}
.intro {
  margin: 0 0 var(--sp-16);
}
.section {
  margin-bottom: var(--sp-14);
}
.row {
  display: flex;
  gap: var(--sp-8);
  flex-wrap: wrap;
  align-items: center;
}
.row.wrap {
  margin-bottom: var(--sp-8);
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.picked {
  margin: var(--sp-8) 0;
  font-size: var(--fs-body-s);
}
.bar {
  display: block;
  width: 100%;
  height: 6px;
  margin-top: var(--sp-10);
}
.failures {
  margin: var(--sp-10) 0 0;
  padding-left: var(--sp-18);
  color: var(--color-danger, #b42318);
  font-size: var(--fs-13);
}
.day {
  margin-bottom: var(--sp-14);
}
.day-head {
  display: flex;
  align-items: baseline;
  gap: var(--sp-8);
  margin-bottom: var(--sp-6);
}
.day-label {
  font-weight: 600;
  font-size: var(--fs-body-s);
}
.thumbs {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
  gap: var(--sp-4);
}
.thumb {
  display: block;
  aspect-ratio: 1;
  border-radius: 8px;
  overflow: hidden;
}
.label {
  display: block;
  margin: var(--sp-4) 0 var(--sp-6);
  font-size: var(--fs-13);
  color: var(--color-ink-2);
}
</style>
