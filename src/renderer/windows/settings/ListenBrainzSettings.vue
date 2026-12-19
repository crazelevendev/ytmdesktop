<script setup lang="ts">
import { onMounted, ref } from "vue";
import YTMDSetting from "../../components/YTMDSetting.vue";

type ValidationResult = {
  checked: boolean;
  valid: boolean;
  userName: string | null;
  error: string | null;
};

const store = window.ytmd.store;
const memoryStore = window.ytmd.memoryStore;
const safeStorage = window.ytmd.safeStorage;

const safeStorageAvailable = ref(false);
const enabled = ref(false);
const tokenSaved = ref(false);
const queuedListens = ref(0);

// The token typed by the user. It is cleared as soon as it is saved (encrypted).
const tokenInput = ref("");
const busy = ref(false);
const validation = ref<ValidationResult | null>(null);

onMounted(async () => {
  safeStorageAvailable.value =
    (await memoryStore.get("safeStorageAvailable")) ?? false;
  queuedListens.value =
    (await memoryStore.get("listenBrainzQueuedListens")) ?? 0;
  enabled.value =
    (await store.get("integrations")).listenBrainzEnabled ?? false;
  tokenSaved.value = !!(await store.get("listenbrainz"))?.userToken;
});

store.onDidAnyChange((newState) => {
  enabled.value = newState.integrations.listenBrainzEnabled ?? false;
  tokenSaved.value = !!newState.listenbrainz?.userToken;
});

memoryStore.onStateChanged((newState) => {
  safeStorageAvailable.value = newState.safeStorageAvailable ?? false;
  queuedListens.value = newState.listenBrainzQueuedListens ?? 0;
});

function enabledChanged() {
  store.set("integrations.listenBrainzEnabled", enabled.value);
}

async function validateToken() {
  busy.value = true;
  validation.value = null;
  try {
    validation.value = await window.ytmd.listenBrainzValidateToken();
  } finally {
    busy.value = false;
  }
}

async function saveToken() {
  const token = tokenInput.value.trim();
  if (!token || !safeStorageAvailable.value) return;

  busy.value = true;
  try {
    // The preload returns the encrypted value as a hex string
    const encrypted = (await safeStorage.encryptString(
      token,
    )) as unknown as string;
    store.set("listenbrainz.userToken", encrypted);
    tokenInput.value = "";
    tokenSaved.value = true;
  } finally {
    busy.value = false;
  }
  await validateToken();
}

function removeToken() {
  store.set("listenbrainz.userToken", null);
  tokenSaved.value = false;
  validation.value = null;
}
</script>

<template>
  <div class="listenbrainz-settings">
    <YTMDSetting
      v-model="enabled"
      type="checkbox"
      name="ListenBrainz scrobbling"
      description="Submit your listens to listenbrainz.org"
      :disabled="!safeStorageAvailable"
      disabled-message="This integration cannot be enabled due to safeStorage being unavailable"
      @change="enabledChanged"
    />
    <template v-if="enabled && safeStorageAvailable">
      <div class="lb-setting">
        <p class="lb-description">
          User token saved:
          <span v-if="tokenSaved" class="lb-ok">Yes</span>
          <span v-else class="lb-error">No</span>
        </p>
        <div class="lb-buttons">
          <button v-if="tokenSaved" :disabled="busy" @click="validateToken">
            Validate token
          </button>
          <button v-if="tokenSaved" :disabled="busy" @click="removeToken">
            Remove token
          </button>
        </div>
      </div>
      <div class="lb-setting">
        <input
          v-model="tokenInput"
          class="lb-token-input"
          type="password"
          autocomplete="off"
          spellcheck="false"
          placeholder="User token from listenbrainz.org/settings"
          @keyup.enter="saveToken"
        />
        <button :disabled="busy || !tokenInput.trim()" @click="saveToken">
          Save and validate
        </button>
      </div>
      <p v-if="validation && validation.valid" class="lb-setting lb-ok">
        Token is valid (user: {{ validation.userName }})
      </p>
      <p
        v-else-if="validation && validation.checked"
        class="lb-setting lb-error"
      >
        Token is not valid: {{ validation.error }}
      </p>
      <p v-else-if="validation" class="lb-setting lb-error">
        Could not check the token: {{ validation.error }}
      </p>
      <p v-if="queuedListens > 0" class="lb-setting lb-description">
        {{ queuedListens }} listen(s) waiting to be sent (offline or server
        error). They are retried every 5 minutes.
      </p>
    </template>
  </div>
</template>

<style scoped>
.lb-setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-left: 12px;
  padding-left: 12px;
  border-left: 1px solid #212121;
}

.lb-description {
  color: #969696;
}

.lb-ok {
  color: #4caf50;
}

.lb-error {
  color: #f44336;
}

.lb-buttons {
  display: flex;
}

.lb-token-input {
  flex-grow: 1;
  padding: 8px;
  border-radius: 4px;
  border: 1px solid #212121;
  background-color: #000000;
  color: inherit;
}

button {
  margin: 3px 3px 3px 4px;
  border-radius: 4px;
  padding: 8px;
  display: flex;
  align-items: center;
  background-color: #212121;
  cursor: pointer;
  border: none;
  color: inherit;
}

button:disabled {
  cursor: default;
  opacity: 0.5;
}
</style>
