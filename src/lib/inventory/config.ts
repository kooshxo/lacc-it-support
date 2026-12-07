export function isInventorySqlEnabled() {
  const backend = process.env.INVENTORY_BACKEND || process.env.DATA_BACKEND;
  return backend === "sql";
}
