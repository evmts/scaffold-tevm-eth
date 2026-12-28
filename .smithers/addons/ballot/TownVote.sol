// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice A local participatory budget. Each address has one ballot and can change it.
contract TownVote {
    error UnknownProject(uint8 project);
    error AlreadyChosen(uint8 project);
    event Voted(address indexed voter, uint8 indexed project, uint8 previous);

    uint256[3] private votes;
    mapping(address => uint8) public choice;

    /// @notice Read all totals and the current caller's selection at the same block.
    function results() external view returns (uint256[3] memory totals, uint8 selected) {
        return (votes, choice[msg.sender]);
    }

    /// @notice Support the garden (1), library (2) or cycle path (3). You can change your vote.
    function vote(uint8 project) external {
        if (project == 0 || project > votes.length) revert UnknownProject(project);
        uint8 previous = choice[msg.sender];
        if (previous == project) revert AlreadyChosen(project);
        if (previous != 0) votes[previous - 1]--;
        votes[project - 1]++;
        choice[msg.sender] = project;
        emit Voted(msg.sender, project, previous);
    }
}
