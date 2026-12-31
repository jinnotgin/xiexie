<script setup lang="ts">
/** Small line icons drawn in the current text colour, with the same rounded weight as the app's borders. */
defineProps<{ name: "flame" | "person" | "speaker" | "cloud" | "device" | "install" | "share" | "menu" | "tabs" | "chevron" | "undo" | "reset" | "clear" | "down" | "words" | "close" | "back" | "next" | "search" | "stopwatch" | "pause" }>();
</script>

<template>
  <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="name === 'flame'">
      <path d="M12 21.5c-4 0-7-2.7-7-6.6 0-3.4 2.3-5.4 3.6-7.6.4 1.6 1.2 2.7 2.4 3.2C11 7 12.6 4.3 15 2.5c-.3 3.3 4 5.6 4 11.4 0 4.3-3 7.6-7 7.6Z" />
      <path d="M12 21.5c-1.7 0-3-1.2-3-3 0-2 1.6-2.9 2.3-4.6 1.6 1.2 3.7 2.4 3.7 4.6 0 1.8-1.3 3-3 3Z" />
    </template>
    <template v-else-if="name === 'person'">
      <circle cx="12" cy="8" r="4.500" /><path d="M4 20.500c1.200-4 4.300-6 8-6s6.800 2 8 6" />
    </template>
    <template v-else-if="name === 'cloud'">
      <path d="M7 19a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 9.5a4.8 4.8 0 0 1-.5 9.5Z" />
      <path d="m9.5 13.8 1.8 1.8 3.4-3.6" />
    </template>
    <template v-else-if="name === 'device'">
      <rect x="5.5" y="2.5" width="13" height="19" rx="3" />
      <path d="M11 18h2" />
    </template>
    <template v-else-if="name === 'install'">
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
      <path d="M12 8.2v7.6M8.2 12h7.6" />
    </template>
    <template v-else-if="name === 'share'">
      <path d="M8.5 9.5H7a1.5 1.5 0 0 0-1.5 1.5v8A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5v-8A1.5 1.5 0 0 0 17 9.5h-1.5" />
      <path d="M12 14V3m-3.5 3.5L12 3l3.5 3.5" />
    </template>
    <template v-else-if="name === 'down'"><path d="m6 9.500 6 6 6-6" /></template>
    <template v-else-if="name === 'close'"><path d="M6 6l12 12M18 6 6 18" /></template>
    <template v-else-if="name === 'stopwatch'"><circle cx="12" cy="13.5" r="7.500" /><path d="M12 13.500v-4M9.500 2.800h5" /></template>
    <template v-else-if="name === 'pause'"><path d="M8 6v12M16 6v12" stroke-width="4.500" /></template>
    <template v-else-if="name === 'search'"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.500 4.500" /></template>
    <template v-else-if="name === 'next'"><path d="M5 12h14m-6-6 6 6-6 6" /></template>
    <template v-else-if="name === 'back'"><path d="M19 12H5m6-6-6 6 6 6" /></template>
    <template v-else-if="name === 'words'">
      <path d="M4 5.500h6.500A1.500 1.500 0 0 1 12 7v13a2 2 0 0 0-2-1.500H4Zm16 0h-6.500A1.500 1.500 0 0 0 12 7v13a2 2 0 0 1 2-1.500h6Z" />
    </template>
    <template v-else-if="name === 'undo'">
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </template>
    <template v-else-if="name === 'menu'"><path d="M5 7.500h14M5 12.500h14M5 17.500h8" /></template>
    <template v-else-if="name === 'tabs'"><rect x="4" y="8" width="12" height="12" rx="3" /><path d="M8.500 4.500H17A3 3 0 0 1 20 7.500V15.500" /></template>
    <template v-else-if="name === 'chevron'"><path d="m14.500 6-6 6 6 6" /></template>
    <template v-else-if="name === 'reset'">
      <path d="M4.2 13.5a8 8 0 1 0 1.900-6.700L4 9" />
      <path d="M4 4v5h5" />
    </template>
    <template v-else-if="name === 'clear'">
      <path d="m7.5 20.5-4-4a1.8 1.8 0 0 1 0-2.5L13.8 3.7a1.8 1.8 0 0 1 2.5 0l4 4a1.8 1.8 0 0 1 0 2.5L10.5 20" />
      <path d="M7.5 20.5h13" />
      <path d="m9 10.5 4.5 4.5" />
    </template>
    <template v-else>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      <path d="M15.5 9a4.2 4.2 0 0 1 0 6" />
      <path d="M18.5 6.5a8 8 0 0 1 0 11" />
    </template>
  </svg>
</template>
