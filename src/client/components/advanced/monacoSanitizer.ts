import createDOMPurify from 'dompurify';

// Monaco clears its hooks after rendering. Keep them isolated from other renderers.
export default createDOMPurify();
