import nkzw from '@nkzw/oxlint-config'
import { defineConfig } from 'oxlint'

export default defineConfig({
  env: nkzw.env,
  extends: [nkzw],
})
