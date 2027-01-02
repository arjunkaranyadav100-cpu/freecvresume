const documentTools = {
  "html2pdf": "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js",
  "pdfjsLib": "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
  "mammoth": "https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js",
  "Tesseract": "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js"
};
const pendingTools = new Map();
function toolLibrary(name) {
  if (window[name]) return Promise.resolve();
  if (!pendingTools.has(name)) {
    pendingTools.set(name,new Promise((resolve,reject)=>{
      const lib = document.createElement("script");
      lib.src = documentTools[name];
      lib.onerror = () => {
        pendingTools.delete(name);
        lib.remove();
        reject(new Error("Could not load the document tool. Check your connection and retry."));
      };
      lib.onload = () => window[name] ? resolve() : lib.onerror();
      document.head.append(lib);
    }));
  }
  return pendingTools.get(name);
}
