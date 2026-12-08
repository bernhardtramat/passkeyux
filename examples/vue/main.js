import { createApp } from 'vue';
import { PasskeyUX } from '@passkeyux/vue';
import { App } from './App.js';

createApp(App).use(PasskeyUX, { api: '/passkeys' }).mount('#root');
