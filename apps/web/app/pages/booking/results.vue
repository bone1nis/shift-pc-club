<script setup lang="ts">
import { BookingPage } from '@fsd/pages/booking'
import { useHead } from '#imports'

useHead({
  title: 'Доступные игровые места — SHIFT',
  meta: [{ name: 'robots', content: 'noindex, follow' }],
})
</script>

<template><BookingPage show-results /></template>
