import handler from './_handler.mjs';

export const config = { maxDuration: 60 };

export default (req, res) => handler(req, res);
