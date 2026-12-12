// Validates request input with Zod schemas BEFORE the controller runs.
//
// Usage:  router.post("/", validate({ body: createSchema }), controller)
//
// Parsed (and therefore trusted, typed, trimmed) values are stored on `req.validated`.
// Controllers must read from `req.validated`, never from raw req.body/params/query.
// (In Express 5 `req.query` is read-only, so we keep all parsed input in one place.)
// A ZodError is turned into a 400 VALIDATION_ERROR by the central error handler.
export function validate(schemas) {
  return (req, _res, next) => {
    req.validated = {
      body: schemas.body ? schemas.body.parse(req.body ?? {}) : undefined,
      params: schemas.params ? schemas.params.parse(req.params) : undefined,
      query: schemas.query ? schemas.query.parse(req.query) : undefined,
    };
    next();
  };
}
