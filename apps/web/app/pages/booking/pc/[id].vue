<script setup lang="ts">
import { BookingPage } from '@fsd/pages/booking'
import { definePageMeta, useRoute } from '#imports'

definePageMeta({
  validate: (route) =>
    typeof route.params.id === 'string' &&
    /^[1-9]\d*$/.test(route.params.id) &&
    Number.isSafeInteger(Number(route.params.id)),
})

const route = useRoute()
</script>

<template><BookingPage :workstation-id="Number(route.params.id)" /></template>
