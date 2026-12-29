import { ref } from "vue";

/** Which side of home is showing. Null until home first opens and picks one. */
export const homeTab = ref<"daily" | "practice" | null>(null);
