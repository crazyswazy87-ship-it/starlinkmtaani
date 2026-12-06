import { useReducedMotion as useFM } from "framer-motion";
export const useReducedMotion = (): boolean => useFM() ?? false;
