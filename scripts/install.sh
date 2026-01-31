#!/bin/bash

cd "$(dirname "$0")"/..

vsce package --skip-license
code --install-extension *.vsix
rm *.vsix
