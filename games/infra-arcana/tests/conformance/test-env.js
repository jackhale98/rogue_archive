// SPDX-License-Identifier: AGPL-3.0-or-later
// Gives upstream's test program (scripts/upstream-tests.sh) this process's IA_TEST_TIME.
/* global Module, ENV */
Module['preRun'] = () => {
  if (process.env.IA_TEST_TIME) ENV['IA_TEST_TIME'] = process.env.IA_TEST_TIME;
};
