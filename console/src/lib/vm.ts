// Shared with the browser: the fix shown when SSH to the VM times out.
export const VM_FIX_COMMAND =
  "aws ec2 authorize-security-group-ingress --region us-east-1 --group-id sg-0123456789abcdef0 --protocol tcp --port 22 --cidr $(curl -s https://checkip.amazonaws.com)/32";
