const TWO_HOURS_MS = 2 * 60 * 60 * 1000;

export const getEstimatedArrivalAt = (sentAt = new Date()) =>
  new Date(sentAt.getTime() + TWO_HOURS_MS);

export const formatShipmentArrival = (value) =>
  new Date(value).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });
