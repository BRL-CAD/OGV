export const getConvertedFileURL = async (id: string): Promise<string> => {
  const modelsEndpoint = process.env.NEXT_PUBLIC_GET_ALL_MODELS_URL;
  if (!modelsEndpoint) throw new Error('Models API URL is not configured');
  const response = await fetch(
    `${modelsEndpoint.replace(/\/$/, '')}/${encodeURIComponent(id)}`
  );
  if (!response.ok)
    throw new Error(`Failed to load model (HTTP ${response.status})`);
  const data = await response.json();
  if (!data.success || !data.data?.convertedFileUrl) {
    throw new Error('Converted file URL not found in response');
  }
  return data.data.convertedFileUrl as string;
};
