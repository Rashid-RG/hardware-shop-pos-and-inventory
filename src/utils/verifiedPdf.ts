// ARS produces complete PDF files, not range responses. Reject error pages
// and interrupted downloads before exposing a blob URL to a browser viewer.
export async function readArsPdf(response: Response): Promise<Blob> {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (response.status !== 200 || type !== 'application/pdf') {
    throw new Error('PDF unavailable. Retry the document, not the transaction.');
  }
  const blob = await response.blob();
  const [header, tail] = await Promise.all([
    blob.slice(0, 8).text(),
    blob.slice(-1024).text(),
  ]);
  if (!/^%PDF-\d\.\d/.test(header) || !/%%EOF\s*$/.test(tail)) {
    throw new Error('Incomplete PDF. Download the document again without repeating the transaction.');
  }
  return blob;
}
