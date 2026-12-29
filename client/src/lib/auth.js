import { createAuthClient } from "better-auth/react"
import { API_BASE_URL } from "./apiUrl"

export const authClient = createAuthClient({
    baseURL: API_BASE_URL || undefined // undefined: this origin
})
