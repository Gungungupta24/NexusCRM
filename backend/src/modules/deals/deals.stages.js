// Separate from deals.service.js because the customers module needs it too, and
// deals.service.js already imports the customers module (avoids a circular import).
export const OPEN_DEAL_STAGES = ["NEW", "CONTACTED", "PROPOSAL", "NEGOTIATION"];

export const isOpenStage = (stage) => OPEN_DEAL_STAGES.includes(stage);
