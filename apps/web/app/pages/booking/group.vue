<script setup lang="ts">
import { navigateTo, useRoute } from '#imports'

const route = useRoute()
await navigateTo(
  { path: '/booking', query: { ...route.query, picker: 'description' } },
  { replace: true },
)
</script>

<template><div /></template>
