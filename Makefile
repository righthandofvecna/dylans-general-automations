
ver:
	echo "export const VERSION = \""$$(jq -r ".version" module.json)"\";" > js/version.mjs



nextver:
  # switch to master branch and pull latest changes
	git checkout master
	git pull
  # increment the version number in module.json
	jq '.version |= (split(".") | .[2] = ((.[2] | tonumber) + 1 | tostring) | join(".")) | .download = "https://github.com/righthandofvecna/dylans-general-automations/releases/download/v\(.version)/module.zip"'  module.json > module.tmp.json && mv module.tmp.json module.json
	echo "export const VERSION = \""$$(jq -r ".version" module.json)"\";" > js/version.mjs
  # create new branch with version name
	git checkout -b v$$(jq -r ".version" module.json)-branch
