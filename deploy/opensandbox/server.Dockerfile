FROM opensandbox/server:release-1.1.1
COPY deploy/opensandbox/apply-resource-profile.py /tmp/keeco-resource-profile.py
RUN python /tmp/keeco-resource-profile.py && rm /tmp/keeco-resource-profile.py
