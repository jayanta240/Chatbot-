import { defineConfig } from 'vite'; export default defineConfig({build:{lib:{entry:'src/embed.ts',name:'ChatbotWidget',fileName:'widget',formats:['iife']}}});
