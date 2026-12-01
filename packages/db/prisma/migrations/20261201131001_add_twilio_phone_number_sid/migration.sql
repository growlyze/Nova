/*
  Warnings:

  - Added the required column `phoneNumberSid` to the `TwilioConnection` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "TwilioConnection" ADD COLUMN     "phoneNumberSid" TEXT NOT NULL;
