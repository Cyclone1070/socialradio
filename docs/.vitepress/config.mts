import { defineConfig } from 'vitepress'

export default defineConfig({
  title: 'SocialRadio Docs',
  titleTemplate: ':title · SocialRadio',
  description: 'Design notes, operating guides and the exact prompts behind every SocialRadio script.',
  lang: 'en-US',
  appearance: true,
  head: [['meta', { name: 'theme-color', content: '#0d0c0a' }], ['link', { rel: 'icon', href: '/logo.svg' }]],
  themeConfig: {
    siteTitle: 'SocialRadio Docs',
    logo: { src: '/logo.svg', width: 24, height: 24 },
    nav: [
      { text: 'Home', link: '/' },
      { text: 'Content pipeline', link: '/content-pipeline.html' },
      { text: 'Prompts', link: '/prompts' },
      { text: 'TTS', link: '/tts/' },
    ],
    sidebar: [
      {
        text: 'Start here',
        items: [
          { text: 'Docs map', link: '/README' },
          { text: 'Prompt system', link: '/prompts' },
          { text: 'Script rules', link: '/script-format' },
          { text: 'Architecture', link: '/architecture' },
        ],
      },
      {
        text: 'Content pipeline',
        items: [
          { text: 'Interactive pipeline', link: '/content-pipeline.html' },
          { text: 'Locked decisions', link: '/content-pipeline-decisions' },
          { text: 'Low-level design', link: '/content-pipeline-low-level-design' },
        ],
      },
      {
        text: 'Source material',
        items: [{ text: 'Reddit ingestion', link: '/reddit' }],
      },
      {
        text: 'Voice',
        items: [
          { text: 'TTS overview', link: '/tts/' },
          { text: 'Cast and voices', link: '/tts/cast' },
          { text: 'Pipeline', link: '/tts/pipeline' },
          { text: 'Quality gates', link: '/tts/quality-gates' },
          { text: 'Provider boundary', link: '/tts/provider-boundary' },
          { text: 'Audit — 21 Dec 2026', link: '/tts/audit-2026-12-21' },
        ],
      },
      {
        text: 'Planning',
        items: [
          { text: 'Roadmap', link: '/operations/roadmap' },
          { text: 'Scaling', link: '/operations/scaling' },
        ],
      },
    ],
    search: { provider: 'local' },
    outline: { level: [2, 3], label: 'On this page' },
    docFooter: { prev: 'Previous page', next: 'Next page' },
    footer: { message: 'SocialRadio · Design notes and operating docs', copyright: 'Last verified 2026-12-22' },
  },
})
