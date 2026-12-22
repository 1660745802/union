import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { router } from './router.js';
import './styles.css';

import { applyStoredTheme } from './composables/theme.js';

applyStoredTheme();
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  if (!localStorage.getItem('union.theme')) applyStoredTheme();
});

createApp(App).use(createPinia()).use(router).mount('#app');
