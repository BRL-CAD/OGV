export const FileExipryCalculate = (expiresIn: number) => {
  if (expiresIn <= 0) return 'Please select the License';
  return `${expiresIn} ${expiresIn === 1 ? 'hour' : 'hours'}`;
};
