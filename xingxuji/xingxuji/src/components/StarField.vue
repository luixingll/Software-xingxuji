<template>
  <div class="starfield" aria-hidden="true">
    <div class="star-nebula"></div>
    <div class="star-far"></div>
    <div class="star-near"></div>
    <i v-for="point in 6" :key="point" class="star-bright"></i>
  </div>
</template>
