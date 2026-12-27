// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

contract Guestbook {
    /// @notice Read the most recent guestbook entry.
    string public message = "Hello, Tevm!";
    /// @notice Total wei tipped by an address.
    mapping(address => uint256) public contributions;
    event Signed(address indexed author, string message, uint256 tip);

    /// @notice Leave a message with an optional tip in local ETH.
    function sign(string calldata note) external payable {
        require(bytes(note).length != 0, "Write a message");
        message = note;
        contributions[msg.sender] += msg.value;
        emit Signed(msg.sender, note, msg.value);
    }
}
