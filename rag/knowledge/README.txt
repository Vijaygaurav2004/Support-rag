========================================
  CUSTOM KNOWLEDGE BASE FILES
========================================

Drop any .txt or .md files here to add custom knowledge to the RAG system.

The indexer (node rag/index-data.js) will automatically:
  1. Read all .txt and .md files from this folder
  2. Split them into chunks
  3. Generate embeddings for each chunk
  4. Include them in the vector search

TIPS:
  - Use clear, complete Q&A pairs
  - Separate topics with blank lines
  - Include specific product details, steps, links
  - Re-run 'node rag/index-data.js' after adding files

EXAMPLE FORMAT:

  Q: How do I update the firmware?
  A: Go to Settings > Device > Check for updates in the Pocket app.
  Make sure your phone is connected to WiFi and the Pocket device
  is nearby. The update will download and install automatically.

  Q: What is the return policy?
  A: We offer a 30-day return window from the delivery date.
  The device must be in like-new condition with original packaging.
  Contact support to initiate a return.
