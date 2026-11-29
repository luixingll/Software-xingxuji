<script setup>
import AuthForm from '../components/auth/AuthForm.vue'
import { authExpired } from '../repository/index.ts'
</script>

<template>
  <main class="login-screen">
    <div class="login-card">
      <p v-if="authExpired" class="status-error" role="alert">登录已过期，请重新登录。</p>
      <AuthForm />
    </div>
  </main>
</template>
