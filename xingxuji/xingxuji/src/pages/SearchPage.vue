<script setup>
import { Search } from 'lucide-vue-next'
import PageHeader from '../components/PageHeader.vue'
import RecordSearch from '../components/RecordSearch.vue'
</script>

<template>
  <PageHeader :eyebrow-icon="Search" eyebrow-text="查找记录" title="全局搜索" />
  <div class="panel p-4"><RecordSearch /></div>
</template>
