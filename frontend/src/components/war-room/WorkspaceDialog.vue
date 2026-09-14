<template>
  <dialog ref="dialog" class="workspace-dialog feature-drawer" :aria-label="label" @cancel.prevent="requestClose" @close="requestClose" @click="onBackdrop" @keydown.tab="trapTab" @keydown.esc.capture.prevent.stop="requestClose">
    <slot />
  </dialog>
</template>

<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps({ label: { type: String, required: true }, initialFocus: { type: String, default: '' }, returnFocus: { type: String, default: '' } })
const emit = defineEmits(['close'])
const dialog = ref(null)
let returnFocus = null
let closing = false

function requestClose() {
  if (closing) return
  closing = true
  dialog.value?.close()
  emit('close')
}

function onBackdrop(event) {
  if (event.target !== dialog.value) return
  const bounds = dialog.value.getBoundingClientRect()
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestClose()
}

function trapTab(event) {
  const elements = [...dialog.value.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')]
    .filter(element => element.getClientRects().length && !element.hidden)
  if (!elements.length) { event.preventDefault(); return }
  const first = elements[0], last = elements.at(-1)
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(async () => {
  returnFocus = props.returnFocus ? document.querySelector(props.returnFocus) : document.activeElement
  dialog.value?.showModal()
  await nextTick()
  const initial = props.initialFocus && dialog.value?.querySelector(props.initialFocus)
  ;(initial || dialog.value?.querySelector('button:not(:disabled),input:not(:disabled)'))?.focus()
})

onBeforeUnmount(() => {
  closing = true
  dialog.value?.close()
  if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
})
</script>
