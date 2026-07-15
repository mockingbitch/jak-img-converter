import pluginVue from 'eslint-plugin-vue'
import { defineConfigWithVueTs, vueTsConfigs } from '@vue/eslint-config-typescript'

export default defineConfigWithVueTs(
  {
    name: 'pixelforge/files',
    files: ['src/**/*.{ts,mts,tsx,vue}'],
  },
  {
    name: 'pixelforge/ignores',
    ignores: ['dist/**', 'node_modules/**', 'src-tauri/**', 'crates/**', 'target/**'],
  },
  pluginVue.configs['flat/essential'],
  vueTsConfigs.recommended,
  {
    name: 'pixelforge/rules',
    rules: {
      // App.vue là root single-word hợp lệ; không ép multi-word cho toàn dự án.
      'vue/multi-word-component-names': 'off',
    },
  },
  {
    // INV-6: chỉ src/api được gọi Tauri invoke(). Các nơi khác dùng `api` từ @/api.
    name: 'pixelforge/no-invoke-outside-api',
    files: ['src/**/*.{ts,mts,tsx,vue}'],
    ignores: ['src/api/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@tauri-apps/api', '@tauri-apps/api/*', '@tauri-apps/plugin-*'],
              message: 'Không gọi Tauri/plugin trực tiếp — đi qua lớp @/api (INV-6, docs/02).',
            },
          ],
        },
      ],
    },
  },
)
