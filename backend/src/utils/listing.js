// Helpers for server-side pagination and search.

export const toSkipTake = ({ page, pageSize }) => ({ skip: (page - 1) * pageSize, take: pageSize });

export const paginationMeta = ({ page, pageSize }, total) => ({
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});

// Case-insensitive "contains" over several columns. `%` and `_` are wildcards in SQL LIKE,
// so they are escaped: searching for "50%" must not match everything starting with 50.
export function searchWhere(search, fields) {
  if (!search) return {};
  const contains = search.replace(/[\\%_]/g, "\\$&");
  return { OR: fields.map((field) => ({ [field]: { contains, mode: "insensitive" } })) };
}

// Two Date objects are never === each other, even for the same moment.
const comparable = (value) => (value instanceof Date ? value.getTime() : value);

// Keeps only the fields whose value really differs, so repeating a PATCH is a no-op.
export function pickChanges(current, input) {
  return Object.fromEntries(Object.entries(input).filter(([key, value]) => value !== undefined && comparable(value) !== comparable(current[key])));
}
