// Pacific calendar dates, shared with the listing refresh clock.
// Return to the regular design after the holiday season without a deployment.
export function isHolidaySeason(day: string) {
  const monthDay = day.slice(5);
  return monthDay >= "11-20" || monthDay <= "01-06";
}
