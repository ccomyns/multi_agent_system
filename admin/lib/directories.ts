export const directories = {
  public: "Public Companies",
  private: "Private Companies",
  firms: "Investment Firms",
};
export type Directory = keyof typeof directories;
export function isDirectory(value: string): value is Directory {
  return Object.hasOwn(directories, value);
}
export function label(value: string) {
  return value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
}
