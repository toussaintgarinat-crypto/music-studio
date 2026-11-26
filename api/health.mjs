import handler from './_handler.mjs';

export const config = { maxDuration: 10 };

export default (req, res) => handler(req, res);
